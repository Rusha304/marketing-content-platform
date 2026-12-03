import type { DesiredAction } from "@/lib/campaigns/model";
import type { Words } from "@/lib/ai/mock-words/types";

/** Korean copy, in 해요체 and, when formal, 합니다체. */
const KO_CTA: Record<DesiredAction, string> = {
  buy: "지금 구매하세요",
  book: "지금 예약하세요",
  quote: "견적을 문의하세요",
  visit: "지금 방문해 보세요",
  contact: "지금 문의하세요",
  learn_more: "자세히 알아보세요",
  sign_up: "지금 가입하세요",
};

// 합니다체 rather than 해요체: the register of formal notices.
const KO_CTA_FORMAL: Record<DesiredAction, string> = {
  buy: "지금 구매하실 수 있습니다",
  book: "예약을 부탁드립니다",
  quote: "견적 문의를 부탁드립니다",
  visit: "방문을 부탁드립니다",
  contact: "문의를 부탁드립니다",
  learn_more: "자세한 내용을 확인해 주십시오",
  sign_up: "지금 가입하실 수 있습니다",
};

// Templates put a fixed noun or a comma after the name, so no particle has to
// agree with a name that may be in any script.
export const KO: Words = {
  objective: { promotion: "프로모션", launch: "신제품 출시", event: "이벤트", awareness: "브랜드 인지도 향상" },
  headline: { promotion: "특별한 혜택", launch: "새로운 소식", event: "초대합니다", awareness: "저희를 소개합니다" },
  hook(objective, name, formal) {
    if (formal) {
      return {
        promotion: `${name} 행사를 안내해 드립니다.`,
        launch: `${name} 출시 소식을 알려 드립니다.`,
        event: `${name}에 여러분을 정중히 초대합니다.`,
        awareness: `${name} 소식을 전해 드립니다.`,
      }[objective];
    }
    return {
      promotion: `${name}, 놓치지 마세요!`,
      launch: `새롭게 선보이는 ${name}!`,
      event: `${name}에 놀러 오세요!`,
      awareness: `${name}, 지금 만나보세요!`,
    }[objective];
  },
  cta: (action, formal) => (formal ? KO_CTA_FORMAL : KO_CTA)[action],
  ctaLine: (cta, formal) => `${cta}${formal ? "." : "!"}`,
  ctaAt: (cta, link, formal) => `${link}에서 ${cta}${formal ? "." : "!"}`,
  keyMessage: (text) => text,
  line(slot, value, subject, amount, objective, { formal, short }) {
    const event = objective === "event";
    switch (slot) {
      case "price":
        return subject ? `${subject} ${value}` : `가격: ${value}`;
      case "discount":
        if (!amount) return subject ? `${subject}: ${value}` : `할인: ${value}`;
        return subject ? `${subject} ${value} 할인` : `${value} 할인`;
      case "promo_start_date":
        if (short) return `${value}부터`;
        if (event) return formal ? `일시: ${value}` : `${value}에 만나요!`;
        return formal ? `${value}부터 시작됩니다.` : `${value}부터 시작해요!`;
      case "promo_end_date":
        if (short) return `${value}까지`;
        return formal ? `${value}까지 진행됩니다.` : `${value}까지 진행돼요!`;
      case "feature":
        return subject ? `${subject}: ${value}` : short ? value : `주요 특징: ${value}`;
      case "location":
        return `${event ? "장소" : "위치"}: ${value}`;
      case "hours":
        return `${short ? "시간" : "운영 시간"}: ${value}`;
      case "contact":
        return short ? value : `문의: ${value}`;
      case "terms":
        return `유의사항: ${value}`;
      case "other":
        return subject ? `${subject}: ${value}` : value;
    }
  },
  details: "한눈에 보기",
  money: (amount, currency) => (currency === "KRW" ? `${amount}원` : null),
  reason: {
    price: "자료에 가격이나 할인 정보가 없습니다.",
    discount: "자료에 할인 정보가 없습니다.",
    promo_start_date: "자료에 시작일이 없습니다.",
    promo_end_date: "자료에 종료일이 없습니다.",
    feature: "자료에 새로운 점에 대한 설명이 없습니다.",
    terms: "자료에 이용 조건이 없습니다.",
    contact: "자료에 연락처가 없고 캠페인 링크도 없습니다.",
    location: "자료에 위치 정보가 없습니다.",
    hours: "자료에 운영 시간이 없습니다.",
    link: "캠페인에 연결할 링크가 없습니다.",
  },
};
