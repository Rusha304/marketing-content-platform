import type { DesiredAction } from "@/lib/campaigns/model";
import { sentence, type Words } from "@/lib/ai/mock-words/types";

/**
 * Simplified Chinese copy, with 您 and set phrases when formal. Yuan are
 * written natively ("1,299元"), and a discount as the share of the price
 * paid: 20% off is "8折", 15% off "8.5折". Full-width colons and 。.
 */

const ZH_CTA: Record<DesiredAction, string> = {
  buy: "立即购买",
  book: "立即预约",
  quote: "获取报价",
  visit: "欢迎到店",
  contact: "立即咨询",
  learn_more: "了解更多",
  sign_up: "立即注册",
};

const ZH_CTA_FORMAL: Record<DesiredAction, string> = {
  buy: "敬请选购",
  book: "敬请预约",
  quote: "欢迎垂询报价",
  visit: "恭候您的光临",
  contact: "欢迎来电垂询",
  learn_more: "敬请了解详情",
  sign_up: "诚邀您注册",
};

const stop = (text: string) => sentence(text, "。");

/**
 * 20% off is 8折, 15% off 8.5折: the tenths of the price paid. A discount
 * that needs more than that (33.33% off) is written as a percent instead,
 * since 6.67折 would read back as 33.3%.
 */
export function zhe(percent: number): string | null {
  const paid = (100 - percent) / 10;
  if (!(paid > 0 && paid < 10) || Math.abs(paid * 10 - Math.round(paid * 10)) > 1e-9) return null;
  return `${Math.round(paid * 10) / 10}折`;
}

export const ZH: Words = {
  objective: { promotion: "促销", launch: "新品发布", event: "活动", awareness: "品牌推广" },
  headline: { promotion: "特别优惠", launch: "全新上市", event: "诚挚邀请", awareness: "认识我们" },
  hook(objective, name, formal) {
    if (formal) {
      return {
        promotion: `${name}现已开启，敬请关注。`,
        launch: `我们荣幸推出${name}。`,
        event: `诚邀您出席${name}。`,
        awareness: `谨向您介绍${name}。`,
      }[objective];
    }
    return {
      promotion: `${name}，不容错过！`,
      launch: `全新推出：${name}！`,
      event: `欢迎参加${name}！`,
      awareness: `快来认识${name}！`,
    }[objective];
  },
  cta: (action, formal) => (formal ? ZH_CTA_FORMAL : ZH_CTA)[action],
  ctaLine: (cta, formal) => (formal ? stop(cta) : `${cta}！`),
  ctaAt: (cta, link) => `${cta}：${link}`,
  keyMessage: (text) => text,
  line(slot, value, subject, amount, objective, { formal, short }) {
    const event = objective === "event";
    switch (slot) {
      case "price":
        return subject ? `${subject}：${value}` : `价格：${value}`;
      case "discount":
        if (!amount) return subject ? `${subject}：${value}` : `优惠：${value}`;
        return subject ? `${subject}：${value}优惠` : `${value}优惠`;
      case "promo_start_date":
        if (short) return `${value}起`;
        if (event) return formal ? `活动日期：${value}` : `${value}与您相见！`;
        return formal ? stop(`活动自${value}起开始`) : `${value}开始！`;
      case "promo_end_date":
        if (short) return `截至${value}`;
        return formal ? stop(`活动截至${value}`) : `${value}截止！`;
      case "feature":
        return subject ? `${subject}：${value}` : short ? value : `亮点：${value}`;
      case "location":
        return `${event ? "地点" : "地址"}：${value}`;
      case "hours":
        return `${short ? "时间" : "营业时间"}：${value}`;
      case "contact":
        return short ? value : `咨询：${value}`;
      case "terms":
        return `注意事项：${value}`;
      case "other":
        return subject ? `${subject}：${value}` : value;
    }
  },
  details: "活动详情",
  reason: {
    price: "资料中没有价格或折扣信息。",
    discount: "资料中没有折扣信息。",
    promo_start_date: "资料中没有开始日期。",
    promo_end_date: "资料中没有结束日期。",
    feature: "资料中没有介绍新品亮点。",
    terms: "资料中没有活动条款。",
    contact: "资料中没有联系方式，活动也没有链接。",
    location: "资料中没有地址信息。",
    hours: "资料中没有营业时间。",
    link: "活动没有可供访问的链接。",
  },
  money: (amount, currency) => (currency === "CNY" ? `${amount}元` : null),
  discount: (percent) => zhe(percent) ?? `${percent}%`,
};
