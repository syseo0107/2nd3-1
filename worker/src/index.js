// 웹페이지(web/)와 AI API 사이의 서버. API 키를 여기에만 두고 브라우저에는 보내지 않는다.
// 지시문을 서버가 정하므로, 접속 암호를 아는 사람도 브랜드 생성 말고 다른 용도로 AI를 부를 수 없다.
import { BadAnswer, TASKS, logoPrompt, parseJson, readInput, textPrompt } from "./text.js";

const SYSTEM = "너는 한국 시장을 잘 아는 브랜드 전략가다. 설명 없이 JSON 객체 하나로만 답한다.";
const ATTEMPTS = 3;
const MAX_BODY = 20_000;
const SECRETS = ["AI_API_KEY", "GEMINI_API_KEY", "ACCESS_CODE"];

const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

/** 화면에 그대로 보여 줄 오류. */
class Failure extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

/** 글자 수나 앞부분이 맞는 정도가 응답 시간으로 드러나지 않게 비교한다. */
async function sameText(a, b) {
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))));
  return crypto.subtle.timingSafeEqual(x, y);
}

async function callAPI(label, url, headers, body) {
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (error) {
    console.error(label, error.name);
    throw new Failure(`${label} API에 연결하지 못했습니다. 잠시 뒤 다시 해 주세요.`);
  }
  if (response.ok) return response;
  const detail = (await response.text()).slice(0, 500);
  console.error(label, response.status, detail);
  const { status } = response;
  // Gemini는 잘못된 키에 401이 아니라 400(API_KEY_INVALID)으로 답한다.
  if (status === 401 || status === 403 || detail.includes("API_KEY_INVALID")) {
    throw new Failure(`서버에 넣은 ${label} API 키가 잘못됐거나 권한이 없습니다.`);
  }
  if (status === 402 || status === 429) throw new Failure(`${label} API 사용 한도를 넘었거나 결제가 필요합니다.`);
  throw new Failure(`${label} API가 응답하지 않았습니다. (HTTP ${status})`);
}

/** LLM에 묻고 답을 검사한다. 조건에 안 맞으면 이유를 알려 주고 다시 시킨다. */
async function write(env, task, input) {
  const messages = [{ role: "system", content: SYSTEM }, { role: "user", content: textPrompt(task, input) }];
  let usable;
  let problem;
  for (let i = 0; i < ATTEMPTS; i++) {
    let answer;
    try {
      const response = await callAPI("텍스트", `${env.AI_BASE_URL}/chat/completions`,
        { Authorization: `Bearer ${env.AI_API_KEY}` }, { model: env.AI_MODEL, messages });
      answer = (await response.json().catch(() => null))?.choices?.[0]?.message?.content ?? "";
    } catch (error) {
      if (usable !== undefined) return usable;
      throw error;
    }
    try {
      return task.check(parseJson(answer), input.brief);
    } catch (error) {
      if (!(error instanceof BadAnswer)) throw error;
      problem = error.message;
      usable = error.usable ?? usable;
    }
    messages.push({ role: "assistant", content: answer },
      { role: "user", content: `조건에 맞지 않습니다: ${problem} 고쳐서 전체 JSON을 다시 답해 주세요.` });
  }
  if (usable !== undefined) return usable;
  throw new Failure(`AI가 ${ATTEMPTS}번 모두 조건에 맞지 않는 답을 했습니다. (${problem})`);
}

/** 이미지 응답은 크기가 커서 서버에서 풀지 않고 그대로 흘려보낸다. 브라우저가 이미지를 꺼낸다. */
async function draw(env, input, index) {
  const response = await callAPI("이미지", `${env.IMAGE_BASE_URL}/models/${env.IMAGE_MODEL}:generateContent`,
    { "x-goog-api-key": env.GEMINI_API_KEY },
    {
      contents: [{ parts: [{ text: logoPrompt(input, index) }] }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1" } },
    });
  return new Response(response.body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

async function handle(request, env) {
  const path = new URL(request.url).pathname.replace("/api/", "");
  const models = { text: env.AI_MODEL, image: env.IMAGE_MODEL };
  if (path === "ping") return json({ ok: true, ready: SECRETS.every((name) => env[name]), models });

  const logo = /^logo\/([1-3])$/.exec(path);
  const task = Object.hasOwn(TASKS, path) ? TASKS[path] : null;
  if (!logo && !task && path !== "login") throw new Failure("없는 주소입니다.", 404);
  if (request.method !== "POST") throw new Failure("POST로 요청해 주세요.", 405);
  if (!env.ACCESS_CODE) throw new Failure("서버에 접속 암호(ACCESS_CODE)가 아직 없습니다.", 500);

  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!(await env.LIMITER.limit({ key: ip })).success) throw new Failure("요청이 너무 많습니다. 1분 뒤 다시 해 주세요.", 429);
  let code = "";
  try {
    code = decodeURIComponent((request.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
  } catch { /* 잘못된 글자는 틀린 암호로 본다 */ }
  if (!(await sameText(code, env.ACCESS_CODE))) throw new Failure("접속 암호가 다릅니다.", 401);
  if (path === "login") return json({ ok: true, models });

  const key = logo ? "GEMINI_API_KEY" : "AI_API_KEY";
  if (!env[key]) throw new Failure(`서버에 ${logo ? "이미지" : "텍스트"} API 키(${key})가 아직 없습니다.`, 500);
  if (Number(request.headers.get("Content-Length")) > MAX_BODY) throw new Failure("보낸 내용이 너무 깁니다.", 413);
  const input = readInput(await request.json().catch(() => null));
  if (!input) throw new Failure("브리프를 확인해 주세요. 필수 항목이 비었거나 내용이 너무 깁니다.", 400);
  if (logo) return draw(env, input, logo[1] - 1);
  if (path === "competitors" && !input.brief.competitors.length) throw new Failure("경쟁사를 적어 주세요.", 400);
  return json({ value: await write(env, task, input) });
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      if (error instanceof Failure) return json({ error: error.message }, error.status);
      console.error(error);
      return json({ error: "서버에서 문제가 생겼습니다." }, 500);
    }
  },
};
