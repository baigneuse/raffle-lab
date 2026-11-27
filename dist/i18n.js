import { uiCatalog } from "./ui-catalog.js";
import { translateData } from "./data-i18n.js";
const supported = ["zh", "ja", "en"];
let locale = "zh";
try {
  const saved = localStorage.getItem("raffle-lab-locale");
  if (supported.includes(saved)) locale = saved;
} catch {}
export const getLocale = () => locale;
export function setLocale(next) {
  if (!supported.includes(next)) return false;
  locale = next;
  try {
    localStorage.setItem("raffle-lab-locale", next);
  } catch {}
  return true;
}
export function t(key, params = {}) {
  const source = String(key ?? "");
  const template =
    locale === "zh"
      ? source
      : (uiCatalog[source]?.[locale] ?? translateData(source, locale));
  return template.replace(/\{([a-zA-Z]+)\}/g, (all, name) =>
    Object.hasOwn(params, name) ? String(params[name]) : all,
  );
}
export const localeTag = () =>
  ({ zh: "zh-CN", ja: "ja-JP", en: "en-US" })[locale];
export const localeNumber = (value, options = {}) =>
  new Intl.NumberFormat(localeTag(), options).format(value);
export function applyLocaleMetadata() {
  document.documentElement.lang = localeTag();
  document.title = t("Raffle Lab — 互动抽选实验室");
  document
    .querySelector('meta[name="description"]')
    ?.setAttribute(
      "content",
      t("数据驱动的互动抽选实验室。逐张応募，探索概率，不设保底。"),
    );
}
