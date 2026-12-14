/**
 * Whether a request asks about the diagram rather than for a change to it.
 *
 * Generate's turn is normally an edit: the answer replaces the document. A
 * question — "读图", "解释一下", "why does this loop?" — has no edit to make,
 * and putting it through the edit pipeline either rewrites the drawing or
 * fails as "never changed the diagram". So the sentence is classified first:
 * a question is answered in the conversation, an instruction still edits.
 *
 * This is a heuristic on purpose. Asking a small local model to classify
 * would cost a second turn, could disagree with itself between attempts, and
 * would have to be understood by every engine. What it is not allowed to do
 * is swallow an edit: any edit verb anywhere wins, so "解释一下，然后加一个
 * 重试" is still an edit.
 */

/** Chinese words that only make sense as an instruction to change the document. */
const EDITS = [
  "加",
  "增加",
  "添加",
  "新增",
  "补",
  "插入",
  "写进",
  "写入",
  "删",
  "去掉",
  "移除",
  "删除",
  "改",
  "修改",
  "调整",
  "换成",
  "替换",
  "变成",
  "设为",
  "设置",
  "移动",
  "移到",
  "放到",
  "重命名",
  "命名",
  "标注",
  "着色",
  "上色",
  "配色",
  "拆",
  "合并",
  "排序",
  "重排",
  "缩短",
  "简化",
  "展开",
  "折叠",
  "更新",
  "修复",
  "修正",
  "重构",
  "生成",
  "画成",
];

/** Chinese words that ask for an account of what is already there. */
const READS = [
  "读图",
  "读一下",
  "看图",
  "解释",
  "说明",
  "讲讲",
  "讲一下",
  "说说",
  "描述",
  "概括",
  "归纳",
  "总结",
  "分析",
  "为什么",
  "为何",
  "是什么",
  "什么意思",
  "指什么",
  "干嘛",
  "作用",
  "含义",
  "看一下",
  "看看",
  "评估",
  "评审",
  "检查",
  "有没有问题",
  "是否",
  "怎么走",
];

/**
 * The same two vocabularies in English, matched as words: "set" must not fire
 * on "settings", nor "add" on "address".
 */
const EDITS_LATIN =
  /\b(add|append|prepend|insert|remove|delete|drop|change|rename|move|connect|disconnect|colou?r|recolou?r|style|replace|reorder|rearrange|simplify|fix|update|make|set|split|merge|expand|collapse|generate|rewrite|restructure|label|shorten|group|ungroup)\b/;
const READS_LATIN =
  /\b(explain|describe|summari[sz]e|review|interpret|understand|why|what|how|read (?:the|this) diagram|walk me through|tell me|meaning)\b/;

/** A sentence that ends in a question mark, or opens like one. */
const ASKING = /[?？]\s*$/;
const ASKING_CJK =
  /^(为什么|为何|怎么|如何|是否|能不能|可不可以|请(?:帮我)?(?:解释|说说|讲讲|描述|看看)|解释|说说|讲讲|描述|读图|看看)/;
const ASKING_LATIN =
  /^(what|why|how|does|is|are|can|could|would|should|explain|describe|summari[sz]e|review)\b/;

/**
 * True when the sentence is a question about the drawing.
 *
 * An edit verb anywhere makes it an edit, because the request that asks for
 * an explanation *and* a change still has a change to make. Everything else
 * falls to the reading side only when it says something a reader would:
 * "读图", "为什么…", a trailing question mark.
 */
export function asksAboutDiagram(request: string): boolean {
  const text = request.trim().toLowerCase();
  if (!text) return false;
  if (EDITS.some((cue) => text.includes(cue)) || EDITS_LATIN.test(text)) return false;
  if (READS.some((cue) => text.includes(cue)) || READS_LATIN.test(text)) return true;
  return ASKING.test(text) || ASKING_CJK.test(text) || ASKING_LATIN.test(text);
}
