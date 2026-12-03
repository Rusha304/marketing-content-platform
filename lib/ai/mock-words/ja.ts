import type { DesiredAction } from "@/lib/campaigns/model";
import { sentence, type Words } from "@/lib/ai/mock-words/types";

/**
 * Japanese copy in です/ます, and in humble keigo when formal. Yen are
 * written natively ("1,299円"), a discount as "20%オフ", dates as Intl
 * writes them ("2027年3月31日"). Full-width colons and the 。 full stop.
 */

const JA_CTA: Record<DesiredAction, string> = {
  buy: "今すぐ購入",
  book: "今すぐ予約",
  quote: "お見積もりはこちら",
  visit: "ご来店をお待ちしています",
  contact: "お問い合わせはこちら",
  learn_more: "詳しくはこちら",
  sign_up: "今すぐ登録",
};

const JA_CTA_FORMAL: Record<DesiredAction, string> = {
  buy: "ご購入はこちらから",
  book: "ご予約を承っております",
  quote: "お見積もりのご依頼を承っております",
  visit: "ご来店を心よりお待ちしております",
  contact: "お気軽にお問い合わせください",
  learn_more: "詳細をご確認ください",
  sign_up: "ご登録をお待ちしております",
};

const stop = (text: string) => sentence(text, "。");

export const JA: Words = {
  objective: { promotion: "プロモーション", launch: "新商品の発売", event: "イベント", awareness: "ブランド認知" },
  headline: { promotion: "特別なお知らせ", launch: "新登場", event: "ご招待", awareness: "私たちについて" },
  hook(objective, name, formal) {
    if (formal) {
      return {
        promotion: `${name}のご案内です。`,
        launch: `${name}の発売をお知らせいたします。`,
        event: `${name}へご招待申し上げます。`,
        awareness: `${name}についてご紹介いたします。`,
      }[objective];
    }
    return {
      promotion: `${name}をお見逃しなく。`,
      launch: `${name}が新登場です。`,
      event: `${name}にぜひお越しください。`,
      awareness: `${name}をご紹介します。`,
    }[objective];
  },
  cta: (action, formal) => (formal ? JA_CTA_FORMAL : JA_CTA)[action],
  ctaLine: (cta) => stop(cta),
  ctaAt: (cta, link) => `${cta}：${link}`,
  keyMessage: (text) => text,
  line(slot, value, subject, amount, objective, { formal, short }) {
    const event = objective === "event";
    switch (slot) {
      case "price":
        return subject ? `${subject}：${value}` : `価格：${value}`;
      case "discount":
        if (!amount) return subject ? `${subject}：${value}` : `割引：${value}`;
        return subject ? `${subject}：${value}オフ` : `${value}オフ`;
      case "promo_start_date":
        if (short) return `${value}から`;
        if (event) return formal ? `開催日：${value}` : stop(`${value}に開催します`);
        return stop(formal ? `${value}より開始いたします` : `${value}からスタートします`);
      case "promo_end_date":
        if (short) return `${value}まで`;
        if (event) return stop(`${value}まで開催します`);
        return stop(formal ? `${value}までとなります` : `${value}までです`);
      case "feature":
        return subject ? `${subject}：${value}` : short ? value : `特長：${value}`;
      case "location":
        return `${event ? "会場" : "所在地"}：${value}`;
      case "hours":
        return `${short ? "時間" : "営業時間"}：${value}`;
      case "contact":
        return short ? value : `お問い合わせ：${value}`;
      case "terms":
        return `ご注意：${value}`;
      case "other":
        return subject ? `${subject}：${value}` : value;
    }
  },
  details: "詳細",
  reason: {
    price: "資料に価格や割引の記載がありません。",
    discount: "資料に割引の記載がありません。",
    promo_start_date: "資料に開始日の記載がありません。",
    promo_end_date: "資料に終了日の記載がありません。",
    feature: "資料に新しい点の説明がありません。",
    terms: "資料に利用条件の記載がありません。",
    contact: "資料に連絡先がなく、キャンペーンにもリンクがありません。",
    location: "資料に所在地の記載がありません。",
    hours: "資料に営業時間の記載がありません。",
    link: "キャンペーンに案内先のリンクがありません。",
  },
  money: (amount, currency) => (currency === "JPY" ? `${amount}円` : null),
};
