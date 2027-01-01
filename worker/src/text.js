// 지시문 만들기와 AI 답 검사. 규칙은 파이썬 본체(brand_app/generators.py, images.py)와 같다.
import namesPrompt from "../../prompts/names.txt";
import slogansPrompt from "../../prompts/slogans.txt";
import storyPrompt from "../../prompts/story.txt";
import colorsPrompt from "../../prompts/colors.txt";
import competitorsPrompt from "../../prompts/competitors.txt";
import LOGO from "../../prompts/logo.json";

const LABELS = { industry: "업종", target: "타겟", keywords: "키워드", tone: "톤앤매너", competitors: "경쟁사", notes: "추가 요청사항" };
const HEX = /^#[0-9A-Fa-f]{6}$/;
const length = (text) => [...text].length;

/** AI 답이 조건에 맞지 않을 때. usable에 값이 있으면 끝까지 못 맞춰도 그 값은 쓴다. */
export class BadAnswer extends Error {
  constructor(message, usable) { super(message); this.usable = usable; }
}

function describe(brief, name) {
  const lines = Object.entries(LABELS)
    .filter(([field]) => brief[field].length)
    .map(([field, label]) => `- ${label}: ${[brief[field]].flat().join(", ")}`);
  if (name) lines.push(`- 브랜드 이름: ${name.korean} (${name.english}), ${name.meaning}`);
  return lines.join("\n");
}

function text(item, field) {
  const value = item?.[field];
  if (typeof value !== "string" || !value.trim()) throw new BadAnswer(`${field} 값이 비어 있습니다.`);
  return value.trim();
}

function list(data, field, low, high = low) {
  const items = data?.[field];
  if (!Array.isArray(items) || items.length < low || items.length > high) {
    throw new BadAnswer(`${field}는 ${low === high ? low : `${low}~${high}`}개여야 합니다.`);
  }
  return items;
}

const pick = (item, fields) => Object.fromEntries(fields.map((field) => [field, text(item, field)]));
const texts = (data, field) => list(data, field, 3).map((value) => text({ [field]: value }, field));

function checkNames(data) {
  const names = list(data, "names", 3, 5).map((item) => pick(item, ["korean", "english", "meaning"]));
  for (const { korean, english } of names) {
    if (!/[가-힣]/.test(korean)) throw new BadAnswer("korean은 한글 이름이어야 합니다.");
    if (!/[A-Za-z]/.test(english) || /[가-힣]/.test(english)) throw new BadAnswer("english는 영문 이름이어야 합니다.");
  }
  if (new Set(names.map((name) => name.korean)).size < names.length) throw new BadAnswer("같은 이름이 두 번 나왔습니다.");
  return names;
}

function checkStory(data) {
  const story = text(data, "story");
  const count = length(story);
  if (count < 250 || count > 350) throw new BadAnswer(`스토리가 ${count}자입니다. 250~350자로 맞춰야 합니다.`, story);
  return story;
}

function checkColors(data) {
  const read = (item) => {
    const color = pick(item, ["hex", "name", "reason"]);
    if (!HEX.test(color.hex)) throw new BadAnswer(`${color.hex}는 HEX 코드가 아닙니다.`);
    return { ...color, hex: color.hex.toUpperCase() };
  };
  const colors = { main: read(data?.main), sub: list(data, "sub", 2, 3).map(read) };
  const codes = [colors.main, ...colors.sub].map((color) => color.hex);
  if (new Set(codes).size < codes.length) throw new BadAnswer("같은 색이 두 번 나왔습니다.");
  return colors;
}

function checkCompetitors(data, brief) {
  return {
    competitors: list(data, "competitors", brief.competitors.length)
      .map((item) => pick(item, ["name", "position", "strength", "gap"])),
    differentiation: texts(data, "differentiation"),
  };
}

export const TASKS = {
  names: { prompt: namesPrompt, check: checkNames },
  slogans: { prompt: slogansPrompt, check: (data) => texts(data, "slogans") },
  story: { prompt: storyPrompt, check: checkStory },
  colors: { prompt: colorsPrompt, check: checkColors },
  competitors: { prompt: competitorsPrompt, check: checkCompetitors },
};

// 넣는 값에 $가 있어도 글자 그대로 들어가도록 함수로 바꾼다.
const fill = (template, key, value) => template.replace(`[[${key}]]`, () => value);

export const textPrompt = (task, { brief, name }) => fill(task.prompt.trim(), "BRIEF", describe(brief, name));

export function logoPrompt({ brief, name, colors }, index) {
  const style = name ? LOGO.styles[index] : `${LOGO.styles[0]} Direction ${index + 1}, different from other drafts.`;
  const lines = [LOGO.intro, `Style: ${style}`, "Brand brief (Korean):", describe(brief)];
  if (name && index > 0) lines.push(fill(LOGO.name_rule, "NAME", name.english));
  if (colors) lines.push(fill(fill(LOGO.color_rule, "MAIN", colors.main.hex), "SUB", colors.sub.map((color) => color.hex).join(", ")));
  return [...lines, LOGO.outro].join("\n");
}

/** 답변에서 JSON 객체를 꺼낸다. ```json 울타리가 붙어도 읽는다. */
export function parseJson(answer) {
  try {
    return JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1));
  } catch {
    throw new BadAnswer("JSON 형식이 아닙니다.");
  }
}

/** 브라우저가 보낸 값을 확인한다. 길이를 제한해 AI 사용량이 커지는 것도 막는다. 잘못됐으면 null. */
export function readInput(body) {
  const short = (value, max) => typeof value === "string" && length(value) <= max;
  const given = body?.brief;
  if (!given || typeof given !== "object") return null;
  const brief = {};
  for (const field of Object.keys(LABELS)) {
    const many = field === "keywords" || field === "competitors";
    const value = given[field] ?? (many ? [] : "");
    const valid = many ? Array.isArray(value) && value.length <= 10 && value.every((item) => short(item, 50)) : short(value, 500);
    if (!valid) return null;
    brief[field] = many ? value.map((item) => item.trim()).filter(Boolean) : value.trim();
  }
  if (!brief.industry || !brief.target || !brief.keywords.length) return null;
  const { name = null, colors = null } = body;
  if (name && !(short(name.korean, 60) && short(name.english, 60) && short(name.meaning, 500))) return null;
  if (colors && !(Array.isArray(colors.sub) && colors.sub.length <= 3 && [colors.main, ...colors.sub].every((color) => HEX.test(color?.hex)))) return null;
  return { brief, name, colors };
}
