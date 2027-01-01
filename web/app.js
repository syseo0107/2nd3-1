// 브리프를 받아 서버에 단계별로 요청하고, 끝나는 것부터 화면에 보여 준다.
const $ = (id) => document.getElementById(id);
const FIELDS = ["industry", "target", "keywords", "tone", "competitors", "notes"];
const LISTS = ["keywords", "competitors"];
const LOGOS = ["심벌", "심벌과 이름", "이름 글자"];
const STEPS = ["names", "slogans", "story", "colors", "logo1", "logo2", "logo3", "competitors"];
const EXAMPLE = {
  industry: "친환경 화장품", target: "20-30대 여성", keywords: ["자연", "순수", "건강"],
  tone: "따뜻하고 신뢰감 있는", competitors: ["이니스프리", "아로마티카"], notes: "이름은 짧고 발음하기 쉽게",
};

// run: 지금 화면의 결과. values에는 단계별 결과, states에는 wait, done, 오류 문구 중 하나가 들어간다.
let run = null;
let controller = null;

/** 요소를 만든다. 글은 항상 글자로만 넣어 AI 답에 HTML이 섞여도 실행되지 않게 한다. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/* ---------- 입력 ---------- */
const split = (text) => text.split(",").map((item) => item.trim()).filter(Boolean);

function readForm() {
  return Object.fromEntries(FIELDS.map((field) => [field, LISTS.includes(field) ? split($(field).value) : $(field).value.trim()]));
}

function writeForm(brief) {
  for (const field of FIELDS) $(field).value = [brief[field] ?? ""].flat().join(", ");
}

function fieldError(field, message = "") {
  $(`${field}-error`).textContent = message;
  $(`${field}-error`).hidden = !message;
  $(field).setAttribute("aria-invalid", String(Boolean(message)));
}

function checkForm(brief) {
  const errors = {
    industry: brief.industry ? "" : "업종을 적어 주세요.",
    target: brief.target ? "" : "타겟을 적어 주세요.",
    keywords: !brief.keywords.length ? "키워드를 하나 이상 적어 주세요."
      : brief.keywords.length > 10 ? "키워드는 10개까지 적을 수 있습니다." : "",
    competitors: brief.competitors.length > 10 ? "경쟁사는 10곳까지 적을 수 있습니다." : "",
    code: $("code").value ? "" : "접속 암호를 적어 주세요.",
  };
  for (const [field, message] of Object.entries(errors)) fieldError(field, message);
  const first = Object.keys(errors).find((field) => errors[field]);
  if (first) $(first).focus();
  return !first;
}

function say(message, isError = false) {
  $("status").textContent = message;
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
    throw new ServerError("서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.");
  }
}

/** Gemini 응답에서 이미지를 꺼내 PNG로 바꾼다. JPEG로 올 때도 있다. */
async function readLogo(data) {
  const candidate = data.candidates?.[0];
  const image = candidate?.content?.parts?.find((part) => part.inlineData)?.inlineData;
  if (!image) throw new ServerError(`이미지 API가 이미지를 주지 않았습니다. (${candidate?.finishReason ?? "이유 없음"})`);
  const bytes = Uint8Array.from(atob(image.data), (char) => char.charCodeAt(0));
  const blob = new Blob([bytes], { type: image.mimeType });
  return image.mimeType === "image/png" ? blob : toPng(blob);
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
    throw new ServerError("받은 이미지를 열지 못했습니다.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

const canvasBlob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, "image/png"));

/* ---------- 실행 ---------- */
async function step(key, signal) {
  const target = run;
  target.states[key] = "wait";
  render();
  const { brief, values } = target;
  const body = { brief, name: values.names?.[0] ?? null, colors: values.colors ?? null };
  try {
    const logo = key.startsWith("logo");
    const data = await post(logo ? `logo/${key.at(-1)}` : key, body, signal);
    target.values[key] = logo ? await readLogo(data) : data.value;
    target.states[key] = "done";
  } catch (error) {
    target.states[key] = signal.aborted ? "취소했습니다." : error.message;
  }
  render();
}

function busy(on) {
  $("fields").disabled = on;
  for (const id of ["submit", "sample"]) $(id).hidden = on;
  $("cancel").hidden = !on;
}

/** 한 번에 하나만 돌게 하고, 끝나면 결과를 브라우저에 남긴다. */
async function work(job) {
  controller = new AbortController();
  busy(true);
  try {
    await job(controller.signal);
  } catch (error) {
    if (error.status === 401) {
      fieldError("code", error.message);
      say("");
    } else say(error.message, true);
    return;
  } finally {
    busy(false);
    controller = null;
    render();
  }
  const failed = STEPS.filter((key) => key in run.states && run.states[key] !== "done").length;
  say(failed ? `${failed}개 항목을 만들지 못했습니다. 아래에서 그 항목만 다시 만들 수 있습니다.` : "모두 만들었습니다.", failed > 0);
  if (Object.keys(run.values).length) await remember(run);
}

async function start() {
  const brief = readForm();
  if (!checkForm(brief)) return;
  const previous = run?.sample ? null : run;
  await work(async (signal) => {
    say("접속 암호를 확인하고 있습니다.");
    const { models } = await post("login", {}, signal);
    try { localStorage.setItem("brand-code", $("code").value); } catch { /* 저장이 막힌 브라우저 */ }
    $("forget").hidden = false;
    const keys = STEPS.filter((key) => key !== "competitors" || brief.competitors.length);
    run = { brief, models, createdAt: new Date().toISOString(), values: {}, states: Object.fromEntries(keys.map((key) => [key, "wait"])) };
    render();
    $("result").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    // 이름이 정해져야 나머지가 같은 브랜드를 가리키고, 로고에는 컬러도 필요하다.
    await step("names", signal);
    await Promise.all([
      step("slogans", signal),
      step("story", signal),
      step("colors", signal).then(() => Promise.all(["logo1", "logo2", "logo3"].map((key) => step(key, signal)))),
      ...(brief.competitors.length ? [step("competitors", signal)] : []),
    ]);
    // 아무것도 만들기 전에 취소했으면 이전 결과를 되돌려 놓는다.
    if (signal.aborted && !Object.keys(run.values).length) {
      run = previous;
      throw new ServerError("취소했습니다.");
    }
  });
}

function retry(key) {
  if (!$("code").value) {
    fieldError("code", "접속 암호를 적어 주세요.");
    $("code").focus();
    return;
  }
  work((signal) => step(key, signal));
}

/* ---------- 결과 화면 ---------- */
function ink(hex) {
  const [red, green, blue] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return red * 0.299 + green * 0.587 + blue * 0.114 > 150 ? "#1A1A1A" : "#FFFFFF";
}

/** 기다리는 중이거나 실패한 단계의 안내. 다 됐으면 null. */
function pending(key) {
  const state = run.states[key];
  if (state === "done") return null;
  if (state === "wait") return [el("p", { className: "wait", textContent: "만들고 있습니다" })];
  const nodes = [el("p", { className: "error", textContent: state })];
  if (key === "names") {
    nodes.push(el("p", { className: "muted", textContent: "이름 없이 만든 결과입니다. 이름까지 넣으려면 위에서 브랜드 만들기를 다시 눌러 주세요." }));
  } else {
    const again = el("button", { type: "button", className: "secondary", textContent: "다시 만들기", disabled: Boolean(controller) });
    again.addEventListener("click", () => retry(key));
    nodes.push(again);
  }
  return nodes;
}

const show = (id, key, make) => $(id).replaceChildren(...(pending(key) ?? make(run.values[key])));

function render() {
  $("result").hidden = !run;
  if (!run) return;
  const { values, states, brief } = run;
  const name = values.names?.[0];
  const main = values.colors?.main.hex;

  $("sample-note").hidden = !run.sample;
  $("hero").style.setProperty("--brand", main ?? "");
  $("hero").style.setProperty("--on-brand", main ? ink(main) : "");
  $("hero-sub").textContent = name ? name.english : brief.industry;
  $("hero-name").textContent = name ? name.korean : states.names === "wait" ? "이름을 짓고 있습니다" : "이름 미정";
  $("hero-slogan").textContent = values.slogans?.[0] ?? "";
  $("hero-colors").replaceChildren(...(values.colors?.sub ?? []).map((color) => {
    const bar = el("i");
    bar.style.background = color.hex;
    return bar;
  }));

  show("names", "names", (names) => [el("ul", { className: "names" }, ...names.map((item, i) => el("li", {},
    el("div", {}, el("strong", { textContent: item.korean }), ...(i ? [] : [el("span", { className: "badge", textContent: "선택" })]),
      el("span", { textContent: item.english })),
    el("p", { textContent: item.meaning }))))]);
  show("slogans", "slogans", (slogans) => [el("ul", {}, ...slogans.map((slogan) => el("li", { textContent: slogan })))]);
  show("story", "story", (story) => [el("p", { className: "body", textContent: story }),
    el("p", { className: "help", textContent: `${[...story].length}자` })]);
  show("colors", "colors", showColors);
  $("logos").replaceChildren(...LOGOS.map(showLogo));
  $("competitors-box").hidden = !("competitors" in states);
  if ("competitors" in states) show("analysis", "competitors", showAnalysis);
  $("save-json").disabled = Boolean(controller);
}

const palette = (colors) => [["메인", colors.main], ...colors.sub.map((color) => ["서브", color])];

function showColors(colors) {
  const list = el("ul", { className: "palette" }, ...palette(colors).map(([role, color]) => {
    const item = el("li", {}, el("span", { textContent: role }), el("b", { textContent: color.hex }), el("span", { textContent: color.name }));
    item.style.background = color.hex;
    item.style.color = ink(color.hex);
    return item;
  }));
  list.style.setProperty("--subs", colors.sub.length);
  const save = el("button", { type: "button", className: "link", textContent: "PNG 저장" });
  save.addEventListener("click", async () => download(await drawPalette(colors), "color_palette.png"));
  return [list, el("ul", { className: "reasons" }, ...palette(colors).map(([, color]) => el("li", { textContent: `${color.name}: ${color.reason}` }))), save];
}

function showLogo(label, i) {
  const key = `logo${i + 1}`;
  const nodes = pending(key);
  if (nodes) return el("div", {}, el("div", { className: "frame" }, ...nodes.slice(0, 1)), el("div", { className: "row" }, el("span", { textContent: label }), ...nodes.slice(1)));
  const blob = run.values[key];
  // 다시 그릴 때마다 주소를 새로 만들지 않도록 기억해 둔다.
  run.urls ??= {};
  run.urls[key] ??= URL.createObjectURL(blob);
  const save = el("button", { type: "button", className: "link", textContent: "PNG 저장" });
  save.setAttribute("aria-label", `${label} 로고 PNG 저장`);
  save.addEventListener("click", async () => download(blob.type === "image/png" ? blob : await toPng(blob), `logo_0${i + 1}.png`));
  return el("div", {}, el("div", { className: "frame" }, el("img", { src: run.urls[key], alt: `${label} 로고 시안` })),
    el("div", { className: "row" }, el("span", { textContent: label }), save));
}

function showAnalysis(analysis) {
  const facts = [["인상", "position"], ["강점", "strength"], ["파고들 틈", "gap"]];
  return [
    el("div", { className: "rivals" }, ...analysis.competitors.map((rival) => el("div", {}, el("h4", { textContent: rival.name }),
      el("dl", {}, ...facts.flatMap(([label, field]) => [el("dt", { textContent: label }), el("dd", { textContent: rival[field] })]))))),
    el("h4", { textContent: "차별화 포인트" }),
    el("ol", { className: "points" }, ...analysis.differentiation.map((point) => el("li", { textContent: point }))),
    el("p", { className: "help", textContent: "웹 검색 없이 AI가 아는 내용으로만 썼습니다. 쓰기 전에 사실을 확인해 주세요." }),
  ];
}

/* ---------- 저장 ---------- */
function download(blob, name) {
  const link = el("a", { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

async function drawPalette(colors) {
  const name = run.values.names?.[0];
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
function saveJson() {
  const { values, states, brief, models, createdAt, sample } = run;
  const errors = Object.entries(states).filter(([, state]) => state !== "done").map(([key, message]) => ({ step: key, message }));
  const result = {
    ...(sample && { sample: true }),
    created_at: createdAt, models, brief,
    names: values.names ?? null, selected_name: values.names?.[0] ?? null,
    slogans: values.slogans ?? null, story: values.story ?? null, colors: values.colors ?? null,
    competitor_analysis: values.competitors ?? null,
    files: {
      palette: values.colors ? "color_palette.png" : null,
      logos: [1, 2, 3].filter((i) => values[`logo${i}`]).map((i) => `logo_0${i}.png`),
    },
    errors,
  };
  download(new Blob([`${JSON.stringify(result, null, 2)}\n`], { type: "application/json" }), "brand_result.json");
}

/** 마지막 결과를 브라우저(IndexedDB)에 남겨 새로 고쳐도 보이게 한다. 막힌 브라우저에서는 그냥 넘어간다. */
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
const remember = ({ urls, ...saved }) => store("readwrite", (results) => results.put(saved, "last"));

/* ---------- 시작 ---------- */
$("form").addEventListener("submit", (event) => { event.preventDefault(); if (!controller) start(); });
$("cancel").addEventListener("click", () => controller?.abort());
$("fill").addEventListener("click", () => { writeForm(EXAMPLE); $("industry").focus(); });
$("save-json").addEventListener("click", saveJson);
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
    const brief = JSON.parse(await file.text());
    if (!brief || typeof brief !== "object" || Array.isArray(brief)) throw new Error();
    writeForm(brief);
    say(`${file.name}을 불러왔습니다.`);
  } catch {
    say("브리프 파일이 JSON 형식에 맞지 않습니다.", true);
  }
});
$("sample").addEventListener("click", async () => {
  try {
    const sample = await (await fetch("sample/sample.json")).json();
    for (const i of [1, 2, 3]) sample.values[`logo${i}`] = await (await fetch(`sample/logo_0${i}.svg`)).blob();
    run = { ...sample, sample: true, states: Object.fromEntries(STEPS.map((key) => [key, "done"])) };
    say("");
    render();
    $("hero-name").focus({ preventScroll: true });
    $("result").scrollIntoView();
  } catch {
    say("예시 결과를 불러오지 못했습니다.", true);
  }
});

try { $("code").value = localStorage.getItem("brand-code") ?? ""; } catch { /* 저장이 막힌 브라우저 */ }
$("forget").hidden = !$("code").value;
const saved = await store("readonly", (results) => results.get("last"));
if (saved && !run && !controller) {
  run = saved;
  writeForm(run.brief);
  render();
}
