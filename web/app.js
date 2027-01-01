// 브리프를 받아 서버에 단계별로 요청하고, 끝나는 것부터 화면에 보여 준다.
import { makeZip } from "./zip.js";

const $ = (id) => document.getElementById(id);
const FIELDS = ["name", "name_english", "industry", "target", "keywords", "tone", "competitors", "notes"];
const LISTS = ["keywords", "competitors"];
const BRIEF_LABELS = { name: "정해 둔 이름", name_english: "영문 표기", industry: "업종", target: "타겟", keywords: "키워드", tone: "톤앤매너", competitors: "경쟁사", notes: "요청사항" };
const KEEP = 10;  // 브라우저에 남겨 두는 결과 수
const LOGOS = ["심벌", "심벌과 이름", "이름 글자"];
const STEPS = ["names", "slogans", "story", "colors", "logo1", "logo2", "logo3", "competitors"];
const EXAMPLE = {
  industry: "친환경 화장품", target: "20-30대 여성", keywords: ["자연", "순수", "건강"],
  tone: "따뜻하고 신뢰감 있는", competitors: ["이니스프리", "아로마티카"], notes: "이름은 짧고 발음하기 쉽게",
};

const STEP_LABELS = { names: "이름", slogans: "슬로건", story: "스토리", colors: "컬러", logo1: "로고 1", logo2: "로고 2", logo3: "로고 3", competitors: "경쟁사 분석" };

// run: 지금 화면의 결과. values에는 단계별 결과, states에는 wait, done, 오류 문구 중 하나가 들어간다.
// picked는 고른 이름의 순서, versions는 이름마다 만들어 둔 { values, states, old } 묶음이다.
// old에는 항목을 다시 만들기 전의 값이 하나씩 들어간다.
let run = null;
let past = [];          // 이 브라우저에 남은 결과. 최근 것이 앞이다
let mine = null;        // 예시를 보는 동안 맡아 두는 내 결과
let controller = null;  // 만드는 중이면 값이 있다
const pickedName = () => run.values.names?.[run.picked] ?? null;

/** 요소를 만든다. 글은 항상 글자로만 넣어 AI 답에 HTML이 섞여도 실행되지 않게 한다. */
function el(tag, { copy, ...props } = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...(copy ? phrase(copy) : []), ...children);
  return node;
}

/* ---------- 줄바꿈 ---------- */
// 뒷말과 붙어야 뜻이 통하는 한 글자 말. "더 / 순수한"처럼 갈라지지 않게 한다.
const LEADS = new Set(["더", "덜", "안", "못", "잘", "다", "이", "그", "한", "두", "세", "새", "첫"]);
const KEEP_MAX = 16;  // 이보다 길면 좁은 화면에서 넘칠 수 있어 묶지 않는다

/** 띄어 쓴 두 말이 한 줄에 있어야 하는지 본다. */
function glued(word, next, after = "") {
  return LEADS.has(word.replace(/^[‘“'"(]/, ""))      // 더 순수하고
    || (next === "수" && /^[있없]/.test(after))        // 선택할 수 있는
    || (word === "수" && /^[있없]/.test(next))
    || (/게$/.test(word) && next.startsWith("하"))      // 떠올리게 하는
    || /^(주세요|않)/.test(next)                       // 눌러 주세요, 확인하지 않습니다
    || /^\d+[,.)]*$/.test(next);                       // 로고 3
}

/** 글을 문장과 묶음으로 나눈 노드로 만든다. 글자는 그대로라 복사해도 달라지지 않는다. */
function phrase(text, bySentence = true) {
  const sentences = bySentence ? text.replace(/([.?!]|항목:) +/g, "$1\n").split("\n") : [text];
  const nodes = sentences.map((sentence) => {
    const words = sentence.split(" ");
    const chunks = [];
    let quoteEnd = -1;  // ‘소나무의 맑은 결’처럼 짧은 인용은 통째로 묶는다
    words.forEach((word, i) => {
      const inQuote = i <= quoteEnd;
      if (!inQuote && /^[‘“]/.test(word)) {
        const end = words.findIndex((other, j) => j >= i && /[’”]/.test(other));
        if (end > i && words.slice(i, end + 1).join(" ").length <= KEEP_MAX) quoteEnd = end;
      }
      // 긴 글의 마지막 줄에 한 단어만 남지 않게 한다.
      const last = !bySentence && i === words.length - 1;
      if (i && (inQuote || last || glued(words[i - 1], word, words[i + 1]))) chunks.push(`${chunks.pop()} ${word}`);
      else chunks.push(word);
    });
    const parts = chunks.flatMap((chunk, i) => {
      // 20-30대, 자연·순수, 결’이라는: 띄어쓰기가 없어도 기호 뒤에서 줄이 바뀌는 말
      const keep = chunk.length <= KEEP_MAX && (chunk.includes(" ") || /\d[-~]\d|·|[’”]./.test(chunk));
      return [i ? " " : "", keep ? el("span", { className: "keep", textContent: chunk }) : chunk];
    });
    return sentences.length > 1 ? [el("span", { className: "s" }, ...parts)] : parts;
  });
  return nodes.flatMap((parts, i) => (i ? [" ", ...parts] : parts));
}
const write = (node, text) => node.replaceChildren(...(text ? phrase(text) : []));

/* ---------- 입력 ---------- */
const split = (text) => text.split(",").map((item) => item.trim()).filter(Boolean);

function readForm() {
  return Object.fromEntries(FIELDS.map((field) => [field, LISTS.includes(field) ? split($(field).value) : $(field).value.trim()]));
}

function writeForm(brief) {
  for (const field of FIELDS) {
    $(field).value = [brief[field] ?? ""].flat().join(", ");
    if ($(field).value && $(`${field}-error`)) fieldError(field);
  }
  if (["name", "tone", "competitors", "notes"].some((field) => $(field).value)) $("more").open = true;
  formChanged();
}

/** 모양이 조금 달라도 내용이 같은 브리프는 같은 글이 되게 한다. */
const briefText = (brief) => JSON.stringify(FIELDS.map((field) => [brief[field] ?? ""].flat().join(", ")));

/** 적던 내용을 남겨 두고, 아래 결과가 지금 브리프와 다르면 알린다. 접속 암호는 여기에 넣지 않는다. */
function formChanged() {
  const brief = readForm();
  try { localStorage.setItem("brand-draft", JSON.stringify(brief)); } catch { /* 저장이 막힌 브라우저 */ }
  $("stale").hidden = !run || Boolean(run.sample) || briefText(brief) === briefText(run.brief);
}

/** 너무 넓은 말이면 더 좁혀 적도록 권한다. 막지는 않는다. */
const VAGUE = {
  target: [/^(모두|모든 ?(사람|연령|고객)들?|누구나|아무나|전체|전 ?연령|일반인|대중|사람들?|고객)$/, "범위가 넓습니다. 예: 퇴근길에 들르는 30대 직장인"],
  keywords: [/^(좋은|좋음|예쁜|멋진|최고|최고의|괜찮은|다양한|특별한|훌륭한)$/, "뜻이 넓습니다. 예: 고요한, 갓 구운, 손으로 만든"],
};
function hint(field) {
  const [pattern, message] = VAGUE[field];
  const words = field === "keywords" ? split($(field).value) : [$(field).value.trim()];
  const vague = words.length > 0 && words.every((word) => pattern.test(word));
  write($(`${field}-hint`), vague ? message : "");
  $(`${field}-hint`).hidden = !vague;
}

/** 적어 둔 내용을 통째로 바꿀 때는 되돌릴 수 있게 한다. */
let before = null;
function replaceForm(brief, message) {
  const old = readForm();
  writeForm(brief);
  before = Object.values(old).some((value) => value.length) && JSON.stringify(old) !== JSON.stringify(readForm()) ? old : null;
  note(message, Boolean(before));
}

function note(message, canUndo = false) {
  $("form-note").hidden = !message;
  write($("form-note-text"), message);
  $("undo").hidden = !canUndo;
}

function fieldError(field, message = "") {
  write($(`${field}-error`), message);
  $(`${field}-error`).hidden = !message;
  $(field).setAttribute("aria-invalid", String(Boolean(message)));
}

function checkForm(brief) {
  const hasLatin = /[A-Za-z]/.test(brief.name_english);
  const errors = {
    name: brief.name_english && !brief.name ? "이름을 적거나 영문 표기를 비워 주세요." : "",
    name_english: brief.name && !hasLatin ? "영문 표기를 적어 주세요." : "",
    industry: brief.industry ? "" : "업종을 적어 주세요.",
    target: brief.target ? "" : "타겟을 적어 주세요.",
    keywords: !brief.keywords.length ? "키워드를 적어 주세요."
      : brief.keywords.length > 10 ? "키워드는 10개까지 적을 수 있습니다." : "",
    competitors: brief.competitors.length > 10 ? "경쟁사는 10곳까지 적을 수 있습니다." : "",
    code: $("code").value ? "" : "접속 암호를 적어 주세요.",
  };
  for (const [field, message] of Object.entries(errors)) fieldError(field, message);
  const first = Object.keys(errors).find((field) => errors[field]);
  if (errors.name || errors.name_english || errors.competitors) $("more").open = true;
  if (first) $(first).focus();
  return !first;
}

/** 아래에 붙은 안내 띠의 문구를 바꾼다. 빈 문구면 띠를 닫는다. */
function say(message, isError = false) {
  $("dock").hidden = !message;
  write($("status"), message);
  $("status").classList.toggle("error", isError);
}

/* ---------- 서버 요청 ---------- */
class ServerError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function post(path, body, signal) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${encodeURIComponent($("code").value)}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const data = await response.json();
    if (response.ok) return data;
    throw new ServerError(data.error ?? "서버에서 문제가 생겼습니다.", response.status);
  } catch (error) {
    if (error instanceof ServerError) throw error;
    if (signal.aborted) throw new ServerError("취소했습니다.");
    throw new ServerError("연결하지 못했습니다. 인터넷을 확인해 주세요.");
  }
}

/** 응답에서 이미지를 꺼내 PNG로 만든다. 모델에 따라 JPEG로 올 수도 있다. */
async function readLogo(data) {
  const image = data.result?.images?.[0]?.b64_json;
  if (!image) throw new ServerError("이미지를 받지 못했습니다.");
  const bytes = Uint8Array.from(atob(image), (char) => char.charCodeAt(0));
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
  const blob = new Blob([bytes], { type: isPng ? "image/png" : "image/jpeg" });
  return isPng ? blob : toPng(blob);
}

async function toPng(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = el("canvas", { width: image.naturalWidth || 1024, height: image.naturalHeight || 1024 });
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return await canvasBlob(canvas);
  } catch {
    throw new ServerError("이미지를 열지 못했습니다.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

const canvasBlob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, "image/png"));

/* ---------- 실행 ---------- */
async function step(key, signal) {
  const { brief, values, states } = run;
  const body = { brief, name: pickedName(), colors: values.colors ?? null };
  states[key] = "wait";
  render();
  try {
    const logo = key.startsWith("logo");
    const data = await post(logo ? `logo/${key.at(-1)}` : key, body, signal);
    values[key] = logo ? await readLogo(data) : data.value;
    states[key] = "done";
    // 중간에 창을 닫아도 만든 데까지는 남도록 하나 끝날 때마다 저장한다.
    if (values.names) await remember(run);
  } catch (error) {
    states[key] = signal.aborted ? "취소했습니다." : error.message;
  }
  render();
}

let timer = 0;
function busy(on) {
  $("fields").disabled = on;
  for (const id of ["submit", "sample", "back"]) $(id).disabled = on;
  for (const id of ["cancel", "progress", "elapsed"]) $(id).hidden = !on;
  $("close").hidden = on;
  $("retry-all").hidden = true;
  clearInterval(timer);
  if (!on) return;
  const started = Date.now();
  const tick = () => { write($("elapsed"), `${Math.floor((Date.now() - started) / 1000)}초 지남. 보통 20~40초.`); };
  tick();
  timer = setInterval(tick, 1000);
}

const failures = () => Object.keys(run.states).filter((key) => run.states[key] !== "done" && run.states[key] !== "wait");

/** 지금 무엇을 만드는지와 몇 개가 끝났는지 알린다. */
function showProgress() {
  if (!controller || !run) return;
  const keys = Object.keys(run.states);
  const waiting = keys.filter((key) => run.states[key] === "wait");
  if (!waiting.length) return;
  const message = waiting.includes("names") ? "이름을 짓는 중"
    : waiting.some((key) => key.startsWith("logo")) ? "로고와 글을 만드는 중" : "글을 쓰는 중";
  $("progress").value = (keys.length - waiting.length) / keys.length;
  say(`${message} (${keys.length - waiting.length}/${keys.length})`);
}

/** 한 번에 하나만 돌게 하고, 끝나면 결과를 브라우저에 남긴다. */
async function work(job) {
  controller = new AbortController();
  busy(true);
  try {
    await job(controller.signal);
  } catch (error) {
    finish();
    if (error.status === 401) {
      fieldError("code", error.message);
      say("");
      $("code").focus();
    } else say(error.message, !error.cancelled);
    return;
  }
  finish();
  const failed = failures();
  say(failed.length ? `만들지 못한 항목: ${failed.map((key) => STEP_LABELS[key]).join(", ")}` : "다 만들었습니다.", failed.length > 0);
  // 이름은 나머지의 기준이라 이름만 다시 만들 수 없다.
  $("retry-all").hidden = !failed.length || failed.includes("names");
  if (Object.keys(run.values).length) await remember(run);
}

function finish() {
  controller = null;
  busy(false);
  render();
}

function scrollToResult() {
  $("hero-name").focus({ preventScroll: true });
  $("result").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/** 이름이 정해진 뒤의 단계들. 로고에는 컬러도 필요하다. */
function makeRest(signal, keys) {
  const logos = () => Promise.all(keys.filter((key) => key.startsWith("logo")).map((key) => step(key, signal)));
  return Promise.all([
    keys.includes("colors") ? step("colors", signal).then(logos) : logos(),
    ...["slogans", "story", "competitors"].filter((key) => keys.includes(key)).map((key) => step(key, signal)),
  ]);
}

const waiting = (keys) => Object.fromEntries(keys.map((key) => [key, "wait"]));

/** 아무것도 만들기 전에 취소했을 때 이전 화면으로 돌아간다. */
function undoCancelled(restore) {
  restore();
  throw Object.assign(new ServerError("취소했습니다."), { cancelled: true });
}

async function start() {
  const brief = readForm();
  // 영문 이름이면 표기를 따로 적지 않아도 된다.
  if (/[A-Za-z]/.test(brief.name) && !/[가-힣]/.test(brief.name) && !brief.name_english) {
    brief.name_english = $("name_english").value = brief.name;
  }
  if (!checkForm(brief)) return;
  for (const field of ["name", "name_english"]) if (!brief[field]) delete brief[field];
  const previous = run?.sample ? mine : run;
  note("");
  await work(async (signal) => {
    say("암호를 확인하는 중");
    const { models } = await post("login", {}, signal);
    try { localStorage.setItem("brand-code", $("code").value); } catch { /* 저장이 막힌 브라우저 */ }
    $("forget").hidden = false;
    const keys = STEPS.filter((key) => key !== "competitors" || brief.competitors.length);
    const names = brief.name && [{ korean: brief.name, english: brief.name_english, meaning: "직접 정한 이름입니다." }];
    const version = names ? { values: { names }, states: { ...waiting(keys), names: "done" }, old: {} }
      : { values: {}, states: waiting(keys), old: {} };
    run = { brief, models, createdAt: new Date().toISOString(), picked: 0, versions: { 0: version }, ...version };
    render();
    scrollToResult();
    if (!names) await step("names", signal);
    await makeRest(signal, keys.slice(1));
    if (signal.aborted && Object.keys(run.values).length === (names ? 1 : 0)) undoCancelled(() => { run = previous; });
    mine = null;
  });
}

/** 다른 이름을 고른다. 이름과 컬러는 그대로 두고 나머지를 새로 만든다. 전에 만든 이름이면 바로 보여 준다. */
async function pick(index) {
  const previous = run.picked;
  const use = (i) => { run.picked = i; Object.assign(run, run.versions[i]); };
  if (run.versions[index]) {
    use(index);
    say("");
    render();
    scrollToResult();
    await remember(run);
    return;
  }
  if (!needCode()) return;
  const { names, colors } = run.values;
  const keys = Object.keys(run.states).filter((key) => key !== "names" && !(key === "colors" && colors));
  const values = colors ? { names, colors } : { names };
  run.versions[index] = { values, states: { names: "done", ...(colors && { colors: "done" }), ...waiting(keys) }, old: {} };
  const count = Object.keys(values).length;
  use(index);
  render();
  scrollToResult();
  await work(async (signal) => {
    const giveUp = () => { use(previous); delete run.versions[index]; };
    try {
      await post("login", {}, signal);
    } catch (error) {
      giveUp();
      throw error;
    }
    await makeRest(signal, keys);
    if (signal.aborted && Object.keys(values).length === count) undoCancelled(giveUp);
  });
}

function needCode() {
  if ($("code").value) return true;
  fieldError("code", "접속 암호를 적어 주세요.");
  $("code").focus();
  return false;
}

function retry(keys) {
  if (needCode()) work((signal) => makeRest(signal, keys));
}

/** 이미 만든 항목 하나만 새로 만든다. 실패하면 있던 것을 그대로 두고, 성공하면 전의 것도 남겨 바꿔 볼 수 있게 한다. */
function remake(key) {
  if (!needCode()) return;
  const { values, states } = run;
  const { old } = run;
  const before = values[key];
  work(async (signal) => {
    await step(key, signal);
    if (states[key] === "done") {
      old[key] = before;
      return;
    }
    const message = states[key];
    states[key] = "done";
    throw Object.assign(new ServerError(`${message} 전에 만든 ${STEP_LABELS[key]} 결과가 남아 있습니다.`), { cancelled: signal.aborted });
  });
}

/** 다시 만들기 전의 것과 지금 것을 서로 바꾼다. */
function swap(key) {
  [run.values[key], run.old[key]] = [run.old[key], run.values[key]];
  render();
  remember(run);
}

/** 다 만든 항목 밑에 붙는 버튼들. */
function remakeButtons(key) {
  if (run.sample) return [];
  const disabled = Boolean(controller);
  return [button(`remake-${key}`, "다시 만들기", () => remake(key), { label: `${STEP_LABELS[key]} 다시 만들기`, disabled }),
    ...(run.old?.[key] ? [button(`swap-${key}`, "이전 것 보기", () => swap(key), { label: `${STEP_LABELS[key]} 이전 것 보기`, disabled })] : [])];
}

/* ---------- 결과 화면 ---------- */
/** 배경색 위에서 더 또렷한 글자색을 고른다. 검정과 흰색 중 나은 쪽은 어떤 배경에서도 대비가 4.5:1을 넘는다. */
function ink(hex) {
  const [red, green, blue] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return red * 0.2126 + green * 0.7152 + blue * 0.0722 > 0.179 ? "#000000" : "#FFFFFF";
}

/** 버튼을 만든다. key는 화면을 다시 그린 뒤에도 키보드 위치를 찾는 데 쓴다. */
function button(key, text, act, { label, className = "link", disabled = false } = {}) {
  const node = el("button", { type: "button", className, textContent: text, disabled });
  node.dataset.key = key;
  if (label) node.setAttribute("aria-label", label);
  node.addEventListener("click", () => act(node));
  return node;
}

function copyButton(key, text, label) {
  return button(key, "복사", async (node) => {
    let done = true;
    try { await navigator.clipboard.writeText(text); } catch { done = false; }
    node.textContent = done ? "복사됨" : "복사 안 됨";
    setTimeout(() => { node.textContent = "복사"; }, 1500);
  }, { label });
}

/** 기다리는 중이거나 실패한 단계의 안내. 다 됐으면 null. */
function pending(key) {
  const state = run.states[key];
  if (state === "done") return null;
  if (state === "wait") return [el("p", { className: "wait", textContent: "만드는 중" })];
  const nodes = [el("p", { className: "error", copy: state })];
  if (key === "names") {
    nodes.push(el("p", { className: "muted", copy: "이름 없이 만든 결과입니다. 이름을 넣으려면 위에서 만들기를 다시 눌러 주세요." }));
  } else {
    nodes.push(button(`retry-${key}`, "다시 만들기", () => retry([key]),
      { label: `${STEP_LABELS[key]} 다시 만들기`, className: "secondary", disabled: Boolean(controller) }));
  }
  return nodes;
}

const show = (id, key, make) => $(id).replaceChildren(...(pending(key) ?? [...make(run.values[key]),
  ...(key === "names" ? [] : [el("div", { className: "again" }, ...remakeButtons(key))])]));

/** 다시 그리면 누르던 버튼이 사라지므로, 같은 버튼이나 그 항목의 제목으로 키보드 위치를 되돌린다. */
function render() {
  const active = document.activeElement;
  const key = active?.dataset.key;
  const section = active?.closest("#result section");
  draw();
  drawPast();
  showProgress();
  if (!key || active.isConnected) return;
  const same = document.querySelector(`[data-key="${key}"]:not(:disabled)`);
  (same ?? section?.querySelector("h3"))?.focus({ preventScroll: true });
}

function draw() {
  $("result").hidden = !run;
  if (!run) return;
  const { values, states, brief } = run;
  const name = pickedName();
  const main = values.colors?.main.hex;

  $("sample-note").hidden = !run.sample;
  drawBrief();
  $("back").hidden = !mine;
  $("hero").style.setProperty("--brand", main ?? "");
  $("hero").style.setProperty("--on-brand", main ? ink(main) : "");
  $("hero-sub").textContent = name && name.english !== name.korean ? name.english : brief.industry;
  $("hero-name").textContent = name ? name.korean : states.names === "wait" ? "이름 짓는 중" : "이름 미정";
  write($("hero-slogan"), values.slogans?.[0]);
  $("hero-colors").replaceChildren(...(values.colors?.sub ?? []).map((color) => {
    const bar = el("i");
    bar.style.background = color.hex;
    return bar;
  }));

  show("names", "names", (names) => [el("ul", { className: "names" }, ...names.map((item, i) => el("li", {},
    el("div", {}, el("strong", { textContent: item.korean }), el("span", { textContent: item.english })),
    el("p", { copy: item.meaning }),
    ...nameAction(item, i)))),
  ...(run.sample || brief.name ? [] : [el("p", { className: "help", copy: "다른 이름을 고르면 컬러만 두고 새로 만듭니다. 만든 결과는 남습니다." })])]);
  show("slogans", "slogans", (slogans) => [el("ul", {}, ...slogans.map((slogan, i) => el("li", {}, el("span", { copy: slogan }),
    copyButton(`copy-slogan${i}`, slogan, `슬로건 ${i + 1} 복사`))))]);
  show("story", "story", (story) => [el("p", { className: "body" }, ...phrase(story, false)),
    el("div", { className: "row" }, el("span", { className: "help", textContent: `${[...story].length}자` }), copyButton("copy-story", story, "브랜드 스토리 복사"))]);
  show("colors", "colors", showColors);
  $("logos").replaceChildren(...LOGOS.map(showLogo));
  for (const node of [$("s-competitors"), document.querySelector('a[href="#s-competitors"]')]) node.hidden = !("competitors" in states);
  if ("competitors" in states) show("analysis", "competitors", showAnalysis);
  $("save-all").disabled = Boolean(controller);
}

/** 이 결과를 어떤 브리프로 만들었는지 보여 준다. */
function drawBrief() {
  const { brief } = run;
  const rows = FIELDS.map((field) => [field, [brief[field] ?? ""].flat().join(", ")]).filter(([, text]) => text);
  $("brief").replaceChildren(el("dl", {}, ...rows.map(([field, text]) => el("div", {}, el("dt", { textContent: BRIEF_LABELS[field] }), el("dd", { textContent: text })))),
    button("use-brief", "브리프 가져오기", () => {
      replaceForm(brief, "브리프를 가져왔습니다.");
      $("form").scrollIntoView();
      $("industry").focus({ preventScroll: true });
    }, { className: "secondary", disabled: Boolean(controller) }));
  formChanged();
}

const runName = (item) => item.values.names?.[item.picked]?.korean ?? "이름 미정";

/** 다시 왔을 때 지난 결과가 있다는 것을 맨 위에서 알린다. */
function drawPast() {
  $("past").hidden = !past.length;
  if (!past.length) return;
  const open = (item) => {
    run = item;
    mine = null;
    say("");
    render();
    scrollToResult();
  };
  const row = (item, i) => [el("span", {}, el("b", { textContent: runName(item) }),
    el("span", { className: "help", textContent: `${item.brief.industry}, ${new Date(item.createdAt).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })}` })),
  button(`past-${i}`, "결과 보기", () => open(item), { label: `${runName(item)} 결과 보기`, className: "secondary", disabled: Boolean(controller) })];
  const [latest, ...others] = past;
  $("past-latest").replaceChildren(...row(latest, 0));
  $("past-more").hidden = !others.length;
  $("past-count").textContent = `${others.length}개 더 보기`;
  $("past-list").replaceChildren(...others.map((item, i) => el("li", { className: "row" }, ...row(item, i + 1))));
}

function nameAction(item, i) {
  if (i === run.picked) return [el("span", { className: "badge", textContent: "선택됨" })];
  if (run.sample) return [];
  const made = Boolean(run.versions[i]);
  return [button(`pick-${i}`, made ? "결과 보기" : "이 이름으로 만들기", () => pick(i),
    { label: `${item.korean}, ${made ? "결과 보기" : "이 이름으로 만들기"}`, className: "secondary", disabled: Boolean(controller) })];
}

const palette = (colors) => [["메인", colors.main], ...colors.sub.map((color) => ["서브", color])];

function showColors(colors) {
  const list = el("ul", { className: "palette" }, ...palette(colors).map(([role, color]) => {
    const item = el("li", {}, el("span", { textContent: role }), el("b", { textContent: color.hex }), el("span", { textContent: color.name }),
      copyButton(`copy-${color.hex}`, color.hex, `${color.hex} 복사`));
    item.style.background = color.hex;
    item.style.color = ink(color.hex);
    return item;
  }));
  list.style.setProperty("--subs", colors.sub.length);
  const save = button("save-colors", "PNG 저장", async () => download(await drawPalette(colors), "color_palette.png"), { label: "컬러 팔레트 PNG 저장" });
  const tip = run.old?.colors ? [el("p", { className: "help", copy: "로고의 컬러는 바뀌지 않습니다. 맞추려면 로고를 다시 만들어 주세요." })] : [];
  return [list, el("ul", { className: "reasons" }, ...palette(colors).map(([, color]) => el("li", { copy: `${color.name}: ${color.reason}` }))), ...tip, save];
}

const urls = new Map();
function showLogo(label, i) {
  const key = `logo${i + 1}`;
  const nodes = pending(key);
  if (nodes) return el("div", {}, el("div", { className: "frame" }, ...nodes.slice(0, 1)), el("div", { className: "row" }, el("span", { textContent: label }), ...nodes.slice(1)));
  const blob = run.values[key];
  // 다시 그릴 때마다 주소를 새로 만들지 않도록 기억해 둔다.
  if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob));
  const save = button(`save-${key}`, "PNG 저장", () => download(blob, `logo_0${i + 1}.png`), { label: `${label} 로고 PNG 저장` });
  return el("div", {}, el("div", { className: "frame" }, el("img", { src: urls.get(blob), alt: `${label} 로고 시안` })),
    el("div", { className: "row" }, el("span", { textContent: label }), save), el("div", { className: "again" }, ...remakeButtons(key)));
}

function showAnalysis(analysis) {
  const facts = [["인상", "position"], ["강점", "strength"], ["빈틈", "gap"]];
  return [
    el("div", { className: "rivals" }, ...analysis.competitors.map((rival) => el("div", {}, el("h4", { textContent: rival.name }),
      el("dl", {}, ...facts.flatMap(([label, field]) => [el("dt", { textContent: label }), el("dd", { copy: rival[field] })]))))),
    el("h4", { textContent: "차별화" }),
    el("ol", { className: "points" }, ...analysis.differentiation.map((point) => el("li", { copy: point }))),
    el("p", { className: "help", copy: "웹 검색 없이 썼습니다. 사실을 확인해 주세요." }),
  ];
}

/* ---------- 저장 ---------- */
function download(blob, name) {
  const link = el("a", { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

async function drawPalette(colors) {
  const name = pickedName();
  const parts = palette(colors);
  const unit = 1600 / (parts.length + 1);
  const canvas = el("canvas", { width: 1600, height: 720 });
  const pen = canvas.getContext("2d");
  const font = getComputedStyle(document.body).fontFamily;
  pen.fillStyle = "#FFFFFF";
  pen.fillRect(0, 0, 1600, 720);
  pen.fillStyle = "#1A1A1A";
  pen.font = `600 40px ${font}`;
  pen.fillText(name ? `${name.korean} (${name.english})` : "컬러 팔레트", 24, 66, 1550);
  let left = 0;
  for (const [role, color] of parts) {
    const width = role === "메인" ? unit * 2 : unit;
    pen.fillStyle = color.hex;
    pen.fillRect(left, 100, width, 620);
    pen.fillStyle = ink(color.hex);
    for (const [text, size, y] of [[role, 26, 590], [color.hex, 36, 636], [color.name, 24, 676]]) {
      pen.font = `${size}px ${font}`;
      pen.fillText(text, left + 24, y, width - 40);
    }
    left += width;
  }
  return canvasBlob(canvas);
}

/** 파이썬 본체의 brand_result.json과 같은 모양으로 저장한다. */
function resultJson() {
  const { values, states, brief, models, createdAt, sample } = run;
  const errors = Object.entries(states).filter(([, state]) => state !== "done").map(([key, message]) => ({ step: key, message }));
  const result = {
    ...(sample && { sample: true }),
    created_at: createdAt, models, brief,
    names: values.names ?? null, selected_name: pickedName(),
    slogans: values.slogans ?? null, story: values.story ?? null, colors: values.colors ?? null,
    competitor_analysis: values.competitors ?? null,
    files: {
      palette: values.colors ? "color_palette.png" : null,
      logos: [1, 2, 3].filter((i) => values[`logo${i}`]).map((i) => `logo_0${i}.png`),
    },
    errors,
  };
  return new Blob([`${JSON.stringify(result, null, 2)}\n`], { type: "application/json" });
}

/** 글, 팔레트, 로고를 ZIP 하나로 저장한다. 파일 이름은 파이썬 본체의 출력 폴더와 같다. */
async function saveAll() {
  const { values } = run;
  const files = [{ name: "brand_result.json", blob: resultJson() }];
  if (values.colors) files.push({ name: "color_palette.png", blob: await drawPalette(values.colors) });
  for (const i of [1, 2, 3]) if (values[`logo${i}`]) files.push({ name: `logo_0${i}.png`, blob: values[`logo${i}`] });
  download(await makeZip(files), `${(pickedName()?.english ?? "").replace(/[^A-Za-z0-9]+/g, "") || "my"}_brand.zip`);
}

/** 결과를 브라우저(IndexedDB)에 남겨 새로 고쳐도 보이게 한다. 막힌 브라우저에서는 그냥 넘어간다. */
function store(mode, act) {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open("brand", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("results");
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const request = act(open.result.transaction("results", mode).objectStore("results"));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      };
    } catch { resolve(null); }
  });
}
/** 결과마다 만든 시각을 열쇠로 저장하고, 오래된 것부터 지워 KEEP개만 남긴다. */
async function remember(result) {
  if (!past.includes(result)) past.unshift(result);
  for (const item of past.splice(KEEP)) await store("readwrite", (results) => results.delete(item.createdAt));
  await store("readwrite", (results) => results.put(result, result.createdAt));
  drawPast();
}

/* ---------- 시작 ---------- */
$("form").addEventListener("submit", (event) => { event.preventDefault(); if (!controller) start(); });
$("cancel").addEventListener("click", () => controller?.abort());
$("close").addEventListener("click", () => say(""));
$("retry-all").addEventListener("click", () => retry(failures()));
$("fill").addEventListener("click", () => replaceForm(EXAMPLE, "예시를 넣었습니다."));
$("undo").addEventListener("click", () => { writeForm(before); note("되돌렸습니다."); $("industry").focus(); });
$("save-all").addEventListener("click", saveAll);
$("back").addEventListener("click", () => { run = mine; mine = null; render(); scrollToResult(); });
$("form").addEventListener("input", (event) => { if (FIELDS.includes(event.target.id)) formChanged(); });
for (const field of Object.keys(VAGUE)) $(field).addEventListener("change", () => hint(field));
$("sample-link").addEventListener("click", () => $("sample").click());
// 주소를 바꾸지 않고 옮겨, 뒤로 가기가 항목 수만큼 늘지 않게 한다.
document.querySelector("#bar nav").addEventListener("click", (event) => {
  const link = event.target.closest("a");
  if (!link) return;
  event.preventDefault();
  const section = document.querySelector(link.getAttribute("href"));
  section.scrollIntoView();
  section.querySelector("h3").focus({ preventScroll: true });
});
// 만드는 중에 창을 닫거나 새로 고치면 브라우저가 한 번 묻는다.
addEventListener("beforeunload", (event) => { if (controller) event.preventDefault(); });
for (const field of ["name", "name_english", "industry", "target", "keywords", "competitors", "code"]) {
  // 오류를 고치기 시작하면 빨간 표시를 바로 지운다.
  $(field).addEventListener("input", () => { if (!$(`${field}-error`).hidden) fieldError(field); });
}
$("forget").addEventListener("click", () => {
  try { localStorage.removeItem("brand-code"); } catch { /* 저장이 막힌 브라우저 */ }
  $("code").value = "";
  $("forget").hidden = true;
  $("code").focus();
});
$("file").addEventListener("change", async () => {
  const [file] = $("file").files;
  $("file").value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const isText = (value) => typeof value === "string" && value.trim() !== "";
    const brief = Object.fromEntries(FIELDS.filter((field) => [data?.[field]].flat().some(isText))
      .map((field) => [field, [data[field]].flat().filter(isText)]));
    if (!Object.keys(brief).length) {
      note(`${file.name}에 브리프가 없습니다. industry, target, keywords가 필요합니다.`);
      return;
    }
    const missing = Object.entries({ industry: "업종", target: "타겟", keywords: "키워드" }).filter(([field]) => !brief[field]).map(([, label]) => label);
    replaceForm(brief, missing.length ? `불러왔습니다. ${missing.join(", ")} 항목은 직접 적어 주세요.` : "불러왔습니다.");
  } catch {
    note(`${file.name}: JSON 형식이 아닙니다.`);
  }
});
$("sample").addEventListener("click", async () => {
  try {
    const sample = await (await fetch("sample/sample.json")).json();
    for (const i of [1, 2, 3]) sample.values[`logo${i}`] = await (await fetch(`sample/logo_0${i}.png`)).blob();
    if (controller) return;
    if (run && !run.sample) mine = run;
    run = { ...sample, sample: true, picked: 0, states: Object.fromEntries(STEPS.map((key) => [key, "done"])) };
    $("made-from").open = true;
    say("");
    render();
    scrollToResult();
  } catch {
    say("예시를 불러오지 못했습니다.", true);
  }
});

try { $("code").value = localStorage.getItem("brand-code") ?? ""; } catch { /* 저장이 막힌 브라우저 */ }
$("forget").hidden = !$("code").value;
if (matchMedia("(max-width: 560px)").matches) $("more").open = false;
let draft = null;
try { draft = JSON.parse(localStorage.getItem("brand-draft")); } catch { /* 없거나 읽을 수 없으면 비워 둔다 */ }
if (draft) writeForm(draft);

const last = await store("readonly", (results) => results.get("last"));
if (last) {
  // 결과를 하나만 남기던 때의 저장분을 새 방식으로 옮긴다.
  await store("readwrite", (results) => results.put(last, last.createdAt));
  await store("readwrite", (results) => results.delete("last"));
}
const saved = ((await store("readonly", (results) => results.getAll())) ?? [])
  .map((item) => ({ picked: 0, versions: { 0: { values: item.values, states: item.states } }, ...item }))
  .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
for (const item of saved) {
  const { versions } = item;
  for (const version of Object.values(versions)) version.old ??= {};
  item.old = versions[item.picked].old;
  // 만드는 중에 창이 닫혀 멈춘 항목. 다시 만들던 것이면 전의 값이 그대로 있다.
  for (const { values, states } of Object.values(versions)) {
    for (const key of Object.keys(states)) if (states[key] === "wait") states[key] = key in values ? "done" : "페이지가 닫혀 멈췄습니다.";
  }
}
past = [...past, ...saved];
if (saved.length && !run && !controller) {
  [run] = saved;
  if (!draft) writeForm(run.brief);
  render();
  const stopped = failures();
  if (stopped.length) {
    busy(false);
    say(`만들지 못한 항목: ${stopped.map((key) => STEP_LABELS[key]).join(", ")}`, true);
    $("retry-all").hidden = stopped.includes("names");
  }
} else drawPast();
